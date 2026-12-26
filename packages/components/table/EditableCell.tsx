import React, { useEffect, useMemo, useRef, useState } from 'react';
import classNames from 'classnames';
import { cloneDeep, get, isFunction, set } from 'lodash-es';
import { Edit1Icon as TdEdit1Icon } from 'tdesign-icons-react';
import log from '@tdesign/common-js/log/index';

import { validate } from '../form/formModel';
import useConfig from '../hooks/useConfig';
import useGlobalIcon from '../hooks/useGlobalIcon';
import { usePersistFn } from '../hooks/usePersistFn';
import { renderCell } from './Cell';

import type { AllValidateResult } from '../form/type';
import type { TableClassName } from './hooks/useClassName';
import type {
  PrimaryTableCellParams,
  PrimaryTableCol,
  PrimaryTableRowEditContext,
  PrimaryTableRowValidateContext,
  TableRowData,
  TdBaseTableProps,
} from './type';

export interface EditableCellProps {
  row: TableRowData;
  rowIndex: number;
  col: PrimaryTableCol<TableRowData>;
  colIndex: number;
  oldCell: PrimaryTableCol<TableRowData>['cell'];
  tableBaseClass?: TableClassName['tableBaseClass'];
  /** 行编辑需要使用 editable。单元格编辑则无需使用，设置为 undefined */
  editable?: boolean;
  readonly?: boolean;
  errors?: AllValidateResult[];
  cellEmptyContent?: TdBaseTableProps['cellEmptyContent'];
  onChange?: (context: PrimaryTableRowEditContext<TableRowData>) => void;
  onValidate?: (context: PrimaryTableRowValidateContext<TableRowData>) => void;
  onRuleChange?: (context: PrimaryTableRowEditContext<TableRowData>) => void;
  /** 行编辑时未保存的输入。单元格因虚拟滚动、翻页等被卸载，再次渲染时用于恢复 */
  draft?: EditableCellDraft;
}

export interface EditableCellDraft {
  value: any;
  /** 输入时的原始值，与当前数据不一致说明数据已更新，不再恢复 */
  originalValue: any;
}

const isSame = (a: any, b: any) => {
  if (typeof a === 'object' && typeof b === 'object') {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return a === b;
};

const EditableCell = (props: EditableCellProps) => {
  const { row, col, colIndex, rowIndex, errors, editable, tableBaseClass, draft } = props;
  const { Edit1Icon } = useGlobalIcon({ Edit1Icon: TdEdit1Icon });
  const tableEditableCellRef = useRef(null);
  const isKeepEditMode = Boolean(col.edit?.keepEditMode);
  const [isEdit, setIsEdit] = useState(() => isKeepEditMode || props.col.edit?.defaultEditable || false);
  const cellValue = get(row, col.colKey);
  const lastCellValue = useRef(cellValue);
  const [editValue, setInnerEditValue] = useState(() =>
    draft && Object.is(draft.originalValue, cellValue) ? draft.value : cellValue,
  );
  const latestEditValue = useRef(editValue);
  const isEditing = useRef(false);
  // 子组件挂载时就可能修改值（如自动聚焦触发 onFocus），早于 useEffect，因此进入编辑态在渲染期间标记
  if (editable ?? isEdit) isEditing.current = true;
  const isCallingInRender = useRef(false);
  // 渲染期间通过 updateEditedCellValue 修改、尚未触发 onRowEdit 的值
  const pendingRowEdit = useRef<{ value: any }>(null);
  const [errorList, setErrorList] = useState<AllValidateResult[]>([]);
  const { classPrefix } = useConfig();

  useEffect(() => {
    if (isKeepEditMode) {
      setIsEdit(true);
    }
  }, [isKeepEditMode]);

  const setEditValue = (val: any) => {
    pendingRowEdit.current = null;
    latestEditValue.current = val;
    setInnerEditValue(val);
  };

  const getCurrentRow = (row: TableRowData, colKey: string, value: any) => {
    if (!colKey) return row;
    // handle colKey like a.b.c
    const [firstKey, ...restKeys] = colKey.split('.') || [];
    const newRow = { ...row };
    if (restKeys.length) {
      newRow[firstKey] = cloneDeep(row[firstKey]);
      set(newRow[firstKey], restKeys.join('.'), value);
    } else {
      set(newRow, colKey, value);
    }
    return newRow;
  };

  const cellParams: PrimaryTableCellParams<TableRowData> = useMemo(
    () => ({
      col,
      row,
      colIndex,
      rowIndex,
    }),
    [col, row, colIndex, rowIndex],
  );

  const currentRow = getCurrentRow(row, col.colKey, editValue);

  // updateEditedCellValue 可能被异步调用，需使用最新的行数据，避免覆盖同一行其他单元格的修改
  // 不能用 useEventCallback：React 16/17 中，子组件挂载时自动聚焦早于它的更新
  const triggerRowEdit = usePersistFn((val: any) => {
    const params = {
      ...cellParams,
      value: val,
      editedRow: getCurrentRow(row, col.colKey, val),
    };
    props.onChange?.(params);
    props.onRuleChange?.(params);
    return params;
  });

  // 判断值是否变化不能用 isSame：File、Map 等序列化后相同，就地修改后再展开的数组也会被误判为没有变化
  const updateEditedCellValue = (val: any) => {
    if (isCallingInRender.current) {
      // 渲染可能被 React 丢弃后重新执行，只能与本次渲染的 state 比较，不能更新 latestEditValue
      if (Object.is(val, editValue)) return;
      setInnerEditValue(val);
      pendingRowEdit.current = { value: val };
      return;
    }
    // 已退出编辑态或单元格已卸载，忽略之后的异步修改
    if (!isEditing.current) return;
    if (Object.is(val, latestEditValue.current)) return;
    setEditValue(val);
    triggerRowEdit(val);
  };

  // edit.on 和 edit.props 在渲染期间执行，其中直接调用 updateEditedCellValue 时，渲染完成后再触发 onRowEdit
  const callInRender = <T,>(callback: () => T): T => {
    isCallingInRender.current = true;
    try {
      return callback();
    } finally {
      isCallingInRender.current = false;
    }
  };

  const editOnListeners = useMemo(
    () =>
      callInRender(() =>
        col.edit?.on?.({
          ...cellParams,
          editedRow: currentRow,
          updateEditedCellValue,
        }),
      ) || {},
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cellParams, currentRow],
  );

  const renderCellNode = () =>
    renderCell(
      { row, col: { ...col, cell: props.oldCell }, rowIndex, colIndex },
      { cellEmptyContent: props.cellEmptyContent },
    );

  const componentProps = useMemo(() => {
    const { edit } = col;
    if (!edit) return {};
    const editProps = isFunction(edit.props)
      ? callInRender(() =>
          (edit.props as Function)({
            ...cellParams,
            editedRow: currentRow,
            updateEditedCellValue,
          }),
        )
      : { ...edit.props };
    // to remove warn: runtime-core.esm-bundler.js:38 [Vue warn]: Invalid prop: type check failed for prop "onChange". Expected Function, got Array
    delete editProps.onChange;
    delete editProps.value;
    edit.abortEditOnEvent?.forEach((item) => {
      delete editProps[item];
    });
    return editProps;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentRow, cellParams, col]);

  const isAbortEditOnChange = useMemo(() => {
    const { edit } = col;
    if (!edit) return false;
    return Boolean(edit.abortEditOnEvent?.includes('onChange'));
  }, [col]);

  const validateEdit = (trigger: 'self' | 'parent', newVal: any) =>
    new Promise<AllValidateResult[] | boolean>((resolve) => {
      const params: PrimaryTableRowValidateContext<TableRowData> = {
        result: [
          {
            ...cellParams,
            errorList: [],
            value: newVal,
          },
        ],
        trigger,
      };
      const rules = isFunction(col.edit.rules) ? col.edit.rules(cellParams) : col.edit.rules;
      if (!col.edit || !rules || !rules.length) {
        props.onValidate?.(params);
        resolve(true);
        return;
      }
      validate(newVal, rules).then((result) => {
        const list = result?.filter((t) => !t.result);
        params.result[0].errorList = list;
        props.onValidate?.(params);
        if (!list || !list.length) {
          setErrorList([]);
          resolve(true);
        } else {
          setErrorList(list);
          resolve(list);
        }
      });
    });

  const updateAndSaveAbort = (outsideAbortEvent: Function, eventName: string, ...args: any) => {
    validateEdit('self', args[0].value).then((result) => {
      if (result !== true) return;
      const oldValue = get(row, col.colKey);
      // 相同的值无需触发变化
      if (!isSame(args[0].value, oldValue)) {
        // 恢复数据，保持受控
        setEditValue(oldValue);
        outsideAbortEvent?.(...args);
      }
      editOnListeners[eventName]?.(args[2]);
      // 此处必须在事件执行完成后异步销毁编辑组件，否则会导致事件清除不及时引起的其他问题
      const timer = setTimeout(() => {
        if (!isKeepEditMode) {
          setIsEdit(false);
        }
        setErrorList([]);
        clearTimeout(timer);
      }, 0);
    });
  };

  const listeners = useMemo<{ [key: string]: Function }>(() => {
    const { edit } = col;
    const isCellEditable = props.editable === undefined;
    if (!isEdit || !isCellEditable) return;
    if (!edit?.abortEditOnEvent?.length) return {};
    // 自定义退出编辑态的事件
    const tListeners = {};
    const outsideAbortEvent = edit?.onEdited;
    edit.abortEditOnEvent.forEach((itemEvent) => {
      if (itemEvent === 'onChange') return;
      tListeners[itemEvent] = (...args: any) => {
        updateAndSaveAbort(
          outsideAbortEvent,
          itemEvent,
          {
            ...cellParams,
            value: editValue,
            trigger: itemEvent,
            newRowData: currentRow,
          },
          ...args,
        );
      };
    });
    return tListeners;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [col, currentRow, isEdit, props.rowIndex]);

  const onEditChange = (val: any, ...args: any) => {
    setEditValue(val);
    const params = triggerRowEdit(val);
    editOnListeners.onChange?.(params);
    const isCellEditable = props.editable === undefined;
    if (isCellEditable && isAbortEditOnChange) {
      const outsideAbortEvent = col.edit?.onEdited;
      // editValue 和 currentRow 更新完成后再执行这个函数
      updateAndSaveAbort(
        outsideAbortEvent,
        'change',
        {
          value: val,
          trigger: 'onChange',
          newRowData: params.editedRow,
          rowIndex: props.rowIndex,
        },
        ...args,
      );
    }
    // 数据变化时，实时校验
    if (col.edit?.validateTrigger === 'change') {
      validateEdit('self', val);
    }
  };

  const documentClickHandler: EventListener = (e) => {
    if (!col.edit || !col.edit.component) return;
    if (!isEdit) return;
    // @ts-ignore some browser is also only support e.path
    const path = e.composedPath?.() || e.path || [];
    const node = path.find((node: HTMLElement) => node.classList?.contains(`${classPrefix}-popup__content`));
    if (node) return;
    const outsideAbortEvent = col.edit.onEdited;
    updateAndSaveAbort(outsideAbortEvent, '', {
      value: editValue,
      trigger: 'document',
      newRowData: currentRow,
      rowIndex: props.rowIndex,
    });
  };

  useEffect(() => {
    // 首次渲染时 editValue 已初始化，此处仅处理数据更新
    if (lastCellValue.current === cellValue) return;
    lastCellValue.current = cellValue;
    setEditValue(cellValue);
  }, [cellValue]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isCellEditable = props.editable === undefined;
    if (!col.edit || !col.edit.component || !isCellEditable) return;
    if (isEdit) {
      document.addEventListener('click', documentClickHandler);
    } else {
      document.removeEventListener('click', documentClickHandler);
    }
    return () => {
      document.removeEventListener('click', documentClickHandler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [col.edit, isEdit, editValue]);

  useEffect(() => {
    isEditing.current = editable ?? isEdit;
    // 退出编辑态时，恢复原始值，等待父组件传入新的 data 值
    if (!isEditing.current) setEditValue(cellValue);
    return () => {
      isEditing.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable, isEdit]);

  useEffect(() => {
    if (!isEditing.current || !pendingRowEdit.current) return;
    const { value } = pendingRowEdit.current;
    pendingRowEdit.current = null;
    // 修改该值的渲染已被丢弃
    if (!Object.is(value, editValue)) return;
    latestEditValue.current = value;
    triggerRowEdit(value);
  });

  useEffect(() => {
    if (props.editable === true) {
      props.onRuleChange?.({
        ...cellParams,
        value: cellValue,
        editedRow: currentRow || row,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.editable, cellValue, row, col, cellParams, currentRow]);

  useEffect(() => {
    setErrorList(errors);
  }, [errors]);

  if (props.readonly) {
    return renderCellNode() || null;
  }

  // 这是非编辑态
  if ((props.editable === undefined && !isEdit) || editable === false) {
    return (
      <div
        className={classNames(tableBaseClass.cellEditable)}
        onClick={(e) => {
          setIsEdit(true);
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
        }}
      >
        {renderCellNode()}
        {col.edit?.showEditIcon !== false && <Edit1Icon />}
      </div>
    );
  }
  const Component = col.edit?.component;
  if (!Component) {
    log.error('Table', 'edit.component is required.');
    return null;
  }
  const errorMessage = errorList?.[0]?.message;

  const tmpEditOnListeners = { ...editOnListeners };
  delete tmpEditOnListeners.onChange;
  // remove conflict events
  if (col.edit?.abortEditOnEvent?.length) {
    col.edit.abortEditOnEvent.forEach((onEventName) => {
      if (tmpEditOnListeners[onEventName]) {
        delete tmpEditOnListeners[onEventName];
      }
    });
  }
  return (
    <div
      className={tableBaseClass.cellEditWrap}
      onClick={(e) => {
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
      }}
    >
      <Component
        ref={tableEditableCellRef}
        status={errorMessage ? errorList?.[0]?.type || 'error' : undefined}
        tips={errorMessage}
        {...componentProps}
        {...listeners}
        {...tmpEditOnListeners}
        value={editValue}
        onChange={onEditChange}
      />
    </div>
  );
};

EditableCell.displayName = 'EditableCell';

export default EditableCell;
