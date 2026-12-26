import { useEffect, useMemo, useRef, useState } from 'react';
import { get, isFunction, pickBy } from 'lodash-es';
import { getEditableKeysMap } from '@tdesign/common-js/table/utils';

import { validate } from '../../form/formModel';

import type { CheckboxGroupValue } from '../../checkbox';
import type { AllValidateResult } from '../../form';
import type { PrimaryTableProps } from '../interface';
import type { PrimaryTableCol, PrimaryTableRowEditContext, TableErrorListMap, TableRowData } from '../type';

export type ErrorListObjectType = PrimaryTableRowEditContext<TableRowData> & {
  errorList: AllValidateResult[];
};

export interface TablePromiseErrorData {
  errors: ErrorListObjectType[];
  errorMap: TableErrorListMap;
}

// 获取可编辑的列（多级表头取叶子节点），不含自定义列配置中隐藏的列
const getEditableColumns = (columns: PrimaryTableCol<TableRowData>[] = [], displayColumns?: CheckboxGroupValue) => {
  const list: { col: PrimaryTableCol<TableRowData>; colIndex: number }[] = [];
  let colIndex = 0;
  const loop = (cols: PrimaryTableCol<TableRowData>[]) => {
    cols.forEach((col) => {
      if (col.children?.length) {
        loop(col.children);
        return;
      }
      if (displayColumns && !displayColumns.includes(col.colKey)) return;
      if (col.edit?.component) list.push({ col, colIndex });
      colIndex += 1;
    });
  };
  loop(columns);
  return list;
};

export function useEditableRow(props: PrimaryTableProps, displayColumns?: CheckboxGroupValue) {
  const cellRuleMap = useMemo(() => new Map<any, PrimaryTableRowEditContext<TableRowData>[]>(), []);
  const { editableRowKeys } = props;
  const latestEditableRowKeys = useRef(editableRowKeys);
  // 校验不通过的错误信息，其中 key 值为 [rowValue, col.colKey].join('__')
  const [errorListMap, setErrorListMap] = useState<TableErrorListMap>({});
  const editableKeysMap = useMemo(
    () => editableRowKeys && getEditableKeysMap(editableRowKeys, props.data, props.rowKey || 'id'),
    [editableRowKeys, props.data, props.rowKey],
  );

  const editableColumns = useMemo(
    () => getEditableColumns(props.columns, displayColumns),
    [props.columns, displayColumns],
  );

  const getErrorKey = (rowValue: any, colKey: string) => [rowValue, colKey].join('__');

  // 一行中可编辑的单元格，对应的错误信息 key
  const getRowErrorKeys = (rowValue: any) =>
    [...(cellRuleMap.get(rowValue) || []), ...editableColumns].map(({ col }) => getErrorKey(rowValue, col.colKey));

  // 行退出编辑态后，丢弃该行未保存的输入，并清除错误信息，避免再次编辑时仍然生效
  useEffect(() => {
    const editingRows = new Set(editableRowKeys);
    latestEditableRowKeys.current?.forEach((rowValue) => {
      if (editingRows.has(rowValue) || !cellRuleMap.has(rowValue)) return;
      const rowRules = cellRuleMap.get(rowValue).map((item) => ({
        ...item,
        editedRow: item.row,
        value: get(item.row, item.col.colKey),
      }));
      cellRuleMap.set(rowValue, rowRules);
    });
    latestEditableRowKeys.current = editableRowKeys;
    const editingKeys = new Set((editableRowKeys || []).map(getRowErrorKeys).flat());
    setErrorListMap((prev) =>
      Object.keys(prev).every((key) => editingKeys.has(key)) ? prev : pickBy(prev, (_, key) => editingKeys.has(key)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editableRowKeys]);

  // 去掉校验期间已退出编辑态的行，这些行不再显示错误
  const omitExitedRowErrors = (errorMap: TableErrorListMap) => {
    if (!editableRowKeys || latestEditableRowKeys.current === editableRowKeys) return errorMap;
    const latestKeys = new Set(latestEditableRowKeys.current);
    const exitedKeys = new Set(
      editableRowKeys
        .filter((key) => !latestKeys.has(key))
        .map(getRowErrorKeys)
        .flat(),
    );
    return pickBy(errorMap, (_, key) => !exitedKeys.has(key));
  };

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

  // 获取一行中需要校验的单元格
  const getRowRules = (rowValue: any, row: TableRowData | undefined, rowIndex: number) => {
    const rowRules = cellRuleMap.get(rowValue);
    if (!row) return rowRules || [];
    const getCurrentContext = <T extends { col: PrimaryTableCol<TableRowData> }>(item: T) => ({
      ...item,
      row,
      editedRow: row,
      value: get(row, item.col.colKey),
    });
    if (editableKeysMap?.[rowValue]) {
      // 编辑中的行尚未渲染过（如虚拟滚动、分页），没有预存校验信息，按列配置校验表格当前的数据
      if (!rowRules) return editableColumns.map((item) => getCurrentContext({ ...item, rowIndex }));
      // 没有未保存的输入，或单元格卸载后数据有更新，校验表格当前的数据
      return rowRules.map((item) => {
        const { colKey } = item.col;
        const hasInput = item.editedRow !== item.row && Object.is(get(item.row, colKey), get(row, colKey));
        return hasInput ? item : getCurrentContext(item);
      });
    }
    // 行已退出编辑态，未保存的输入不再有效，校验表格当前的数据
    return (rowRules || []).map(getCurrentContext);
  };

  /**
   * 校验一行的数据
   * @param rowValue 行唯一标识
   * @param row 表格当前的行数据，可能不存在
   * @param rowIndex 行下标
   */
  const validateOneRowData = (rowValue: any, row: TableRowData | undefined, rowIndex: number) => {
    const list = getRowRules(rowValue, row, rowIndex).map(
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
      const data = props.data || [];
      const rowIndex = data.findIndex((item) => get(item, props.rowKey || 'id') === rowValue);
      const row = data[rowIndex];
      if (!row && !cellRuleMap.has(rowValue)) {
        // 不能返回空结果，否则会被当作校验通过
        reject(new Error(`TDesign Table: validateRowData failed, row "${rowValue}" does not exist.`));
        return;
      }
      validateOneRowData(rowValue, row, rowIndex).then(({ errors, errorMap }) => {
        // 只更新当前行的错误信息，保留其他行的
        const rowErrorKeys = getRowErrorKeys(rowValue);
        setErrorListMap((prev) => ({
          ...pickBy(prev, (_, key) => !rowErrorKeys.includes(key)),
          ...omitExitedRowErrors(errorMap),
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
      promiseList.push(validateOneRowData(rowValue, data[i], i));
    }
    return new Promise((resolve, reject) => {
      Promise.all(promiseList).then((rList) => {
        const allErrorListMap: TableErrorListMap = {};
        rList.forEach(({ errorMap } = { errors: [], errorMap: {} }) => {
          errorMap && Object.assign(allErrorListMap, errorMap);
        });
        setErrorListMap(omitExitedRowErrors(allErrorListMap));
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
