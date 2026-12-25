import { useEffect, useMemo, useState } from 'react';
import { get, isFunction, pickBy } from 'lodash-es';
import { getEditableKeysMap } from '@tdesign/common-js/table/utils';

import { validate } from '../../form/formModel';

import type { AllValidateResult } from '../../form';
import type { PrimaryTableProps } from '../interface';
import type { PrimaryTableRowEditContext, TableErrorListMap, TableRowData } from '../type';

export type ErrorListObjectType = PrimaryTableRowEditContext<TableRowData> & {
  errorList: AllValidateResult[];
};

export interface TablePromiseErrorData {
  errors: ErrorListObjectType[];
  errorMap: TableErrorListMap;
}

export function useEditableRow(props: PrimaryTableProps) {
  const cellRuleMap = useMemo(() => new Map<any, PrimaryTableRowEditContext<TableRowData>[]>(), []);
  const { editableRowKeys } = props;
  // 校验不通过的错误信息，其中 key 值为 [rowValue, col.colKey].join('__')
  const [errorListMap, setErrorListMap] = useState<TableErrorListMap>({});
  const editableKeysMap = useMemo(
    () => editableRowKeys && getEditableKeysMap(editableRowKeys, props.data, props.rowKey || 'id'),
    [editableRowKeys, props.data, props.rowKey],
  );

  const getErrorKey = (rowValue: any, colKey: string) => [rowValue, colKey].join('__');

  // 一行中参与过编辑的单元格，对应的错误信息 key
  const getRowErrorKeys = (rowValue: any) =>
    (cellRuleMap.get(rowValue) || []).map(({ col }) => getErrorKey(rowValue, col.colKey));

  // 行退出编辑态后，清除该行的错误信息，避免再次编辑时仍然显示
  useEffect(() => {
    if (!editableRowKeys) return;
    const editingKeys = new Set(editableRowKeys.map(getRowErrorKeys).flat());
    setErrorListMap((prev) =>
      Object.keys(prev).every((key) => editingKeys.has(key)) ? prev : pickBy(prev, (_, key) => editingKeys.has(key)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editableRowKeys]);

  const getErrorListMapByErrors = (errors: ErrorListObjectType[]): TableErrorListMap => {
    const errorMap: TableErrorListMap = {};
    errors.forEach(({ row, col, errorList }) => {
      const rowValue = get(row, props.rowKey || 'id');
      const key = getErrorKey(rowValue, col.colKey);
      if (errorList?.length) {
        errorMap[key] = errorList;
      } else {
        delete errorMap[key];
      }
    });
    return errorMap;
  };

  // 校验一行的数据
  const validateOneRowData = (rowValue: any) => {
    let rowRules = cellRuleMap.get(rowValue) || [];
    if (rowRules.length && !editableKeysMap?.[rowValue]) {
      // 行已退出编辑态，未保存的输入不再有效，校验表格当前的数据
      const row = props.data?.find((item) => get(item, props.rowKey || 'id') === rowValue);
      if (row) {
        rowRules = rowRules.map((item) => ({
          ...item,
          row,
          editedRow: row,
          value: get(row, item.col.colKey),
        }));
      }
    }
    const list = rowRules.map(
      (item) =>
        new Promise<ErrorListObjectType>((resolve) => {
          const { editedRow, col } = item;
          const rules = isFunction(col.edit.rules) ? col.edit.rules(item) : col.edit.rules;
          if (!col.edit || !rules || !rules) {
            resolve({ ...item, errorList: [] });
            return;
          }
          validate(get(editedRow, col.colKey), rules).then((r) => {
            resolve({ ...item, errorList: r.filter((t) => !t.result) });
          });
        }),
    );
    return new Promise<TablePromiseErrorData>((resolve, reject) => {
      Promise.all(list).then((errors) => {
        resolve({
          errors: errors.filter((t) => t.errorList?.length),
          errorMap: getErrorListMapByErrors(errors),
        });
      }, reject);
    });
  };

  /**
   * 校验表格单行数据（对外开放方法，修改时需慎重）
   * @param rowValue 行唯一标识
   */
  const validateRowData = (rowValue: any) =>
    new Promise((resolve, reject) => {
      validateOneRowData(rowValue).then(({ errors, errorMap }) => {
        // 只更新当前行的错误信息，保留其他行的
        const rowErrorKeys = getRowErrorKeys(rowValue);
        setErrorListMap((prev) => ({
          ...pickBy(prev, (_, key) => !rowErrorKeys.includes(key)),
          ...errorMap,
        }));
        // 缺少校验文本显示
        const tTrigger = 'parent';
        props.onRowValidate?.({ trigger: tTrigger, result: errors });
        resolve({ trigger: tTrigger, result: errors });
      }, reject);
    });

  /**
   * 校验整个表格数据（对外开放方法，修改时需慎重）
   */
  const validateTableData = () => {
    const promiseList: Promise<TablePromiseErrorData>[] = [];
    const data = props.data || [];
    for (let i = 0, len = data.length; i < len; i++) {
      const rowValue = get(data[i], props.rowKey || 'id');
      promiseList.push(validateOneRowData(rowValue));
    }
    return new Promise((resolve, reject) => {
      Promise.all(promiseList).then((rList) => {
        const allErrorListMap: TableErrorListMap = {};
        rList.forEach(({ errorMap } = { errors: [], errorMap: {} }) => {
          errorMap && Object.assign(allErrorListMap, errorMap);
        });
        setErrorListMap(allErrorListMap);
        props.onValidate?.({ result: allErrorListMap });
        resolve({ result: allErrorListMap });
      }, reject);
    });
  };

  const onRuleChange = (context: PrimaryTableRowEditContext<TableRowData>) => {
    // 编辑行，预存校验信息，方便最终校验
    if (props.editableRowKeys) {
      const rowValue = get(context.row, props.rowKey || 'id');
      const rules = cellRuleMap.get(rowValue);
      if (rules) {
        const index = rules.findIndex((t) => t.col.colKey === context.col.colKey);
        if (index === -1) {
          rules.push(context);
        } else {
          rules[index] = context;
        }
        cellRuleMap.set(rowValue, rules);
      } else {
        cellRuleMap.set(rowValue, [context]);
      }
    }
  };

  const clearValidateData = () => {
    setErrorListMap({});
  };

  return {
    errorListMap,
    editableKeysMap,
    validateRowData,
    validateTableData,
    clearValidateData,
    onRuleChange,
  };
}
